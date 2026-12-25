import { describe, expect, test } from 'claude-code/testing'

import { isIn, parse, toShell } from '../hooks/glob'

describe('glob', () => {
  test('a pattern is found anywhere, with the characters the shell gives a meaning', () => {
    const found = [
      ['build', 'make build all'],
      ['make*build', 'make -C /x build'],
      ['sh[!a-z]', 'sh -c'],
      ['[Mm]ake', 'cmake'],
      ['x[]]', 'x]y'],
      ['a\\*b', 'a*b'],
      ['a[0-9]b', 'a5b'],
      ['a*b', 'a\nb'],
      ['a[b-]', 'a-c'],
      ['yt-dlp', 'yt-dlp x'],
      ['x[!(]', 'xa'],
      ['x[a^]', 'x^b'],
      ['*x*', 'axb'],
      ['ab*ab', 'abab'],
      ['a[!b]', 'ab ac'],
      ['x\\', 'x\\y'],
    ] as const
    for (const [glob, text] of found)
      expect(isIn([glob], text), glob).toBe(true)
    const lost = [
      ['sh[!a-z]', '"shell"'],
      ['a\\*b', 'axxb'],
      ['a[!0-9]', 'a5b'],
      ['.py', 'xpy'],
      ['ab*b', 'xab'],
      ['ab*ab', 'aba b'],
      ['x[!a-z]', 'x'],
    ] as const
    for (const [glob, text] of lost)
      expect(isIn([glob], text), glob).toBe(false)
    expect(isIn(['no', 'yes'], 'yes'), 'any of them').toBe(true)
    expect([isIn([], 'x'), isIn(undefined, 'x')]).toEqual([false, false])
  })

  test('the same pattern is found again in the next text from its start', () => {
    expect(['a b', 'a b', 'b a'].map(text => isIn(['a*b'], text))).toEqual([
      true,
      true,
      false,
    ])
  })

  test('what is not understood is refused, never read as something else', () => {
    for (const glob of [
      '',
      '*',
      'a?c',
      'a*b*c',
      'x[[:space:]]',
      'x[z-a]',
      'x[a-Z]',
      'x[ -/]',
      'x[^a]b',
      'a[',
      'x[a\\]]',
      'x[ж]',
      '[!a-z]rm',
      '*[!a-z]rm',
      '[ ;]rm',
      'git[ ]push',
      '[ ;]*rm',
      '*[ ;]*rm',
    ])
      expect(() => parse(glob), glob).toThrow()
  })

  test('what means something to a regular expression alone is an ordinary character', () => {
    for (const text of [
      'a.b',
      '(x)',
      'a+b',
      '^a$',
      'a|b',
      '{1}',
      'a]b',
      'a/b',
      'a-b',
    ])
      expect(isIn([text], `-${text}-`), text).toBe(true)
    expect(isIn(['a.b'], 'axb')).toBe(false)
  })

  test('for the shell a range is written out, and what means something to it alone is escaped', () => {
    expect(
      [
        'git*commit',
        'x[!0-3]',
        'a b;$(c)`',
        'x[]a]',
        '\\*',
        "it's",
        'a\nb',
      ].map(toShell),
    ).toEqual([
      'git*commit',
      'x[!0123]',
      'a\\ b\\;\\$\\(c\\)\\`',
      'x[\\]a]',
      '\\*',
      "it\\'s",
      "a'\n'b",
    ])
  })
})
