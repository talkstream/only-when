// The words of a condition: shell patterns, narrowed to what every shell reads
// alike, so that the same words work here and in a gate.

/**
 * What stands in a pattern between two `*`: plain text, or one character out of a
 * class.
 */
type Part = string | { isNot: boolean; chars: string }

/**
 * `a-z` written out: in some languages a shell takes capitals, too, for being
 * between `a` and `z`.
 */
const spread = (body: string, glob: string): string => {
  let out = ''
  for (let i = 0; i < body.length; i += 1) {
    const [from = '', dash, to] = body.slice(i, i + 3)
    if (dash !== '-' || to === undefined) {
      out += from
      continue
    }
    if (!/^([a-z]-[a-z]|[A-Z]-[A-Z]|\d-\d)$/.test(`${from}-${to}`) || from > to)
      throw new Error(`a range goes from a to z, A to Z or 0 to 9: ${glob}`)
    for (let code = from.charCodeAt(0); code <= to.charCodeAt(0); code += 1)
      out += String.fromCharCode(code)
    i += 2
  }
  return out
}

const readClass = (
  glob: string,
  from: number,
): { isNot: boolean; chars: string; end: number } => {
  const isNot = glob[from] === '!'
  const start = isNot ? from + 1 : from
  // A `]` right at the start is a member of the class, not its end.
  const end = glob.indexOf(']', start + 1)
  const body = glob.slice(start, end)
  if (end < 0 || /[\\[]|^\^|[^ -~]/.test(body))
    throw new Error(
      `a class is closed and holds plain characters, without ^ at its start, \\ or [: ${glob}`,
    )
  return { isNot, chars: spread(body, glob), end }
}

/**
 * A pattern cut at its `*`. Throws, with the reason, on what a shell and this
 * module could read in two ways, or a shell too slowly.
 */
export const parse = (glob: string): Part[][] => {
  const pieces: Part[][] = [[]]
  const put = (part: Part): void => {
    const piece = pieces.at(-1) ?? []
    const last = piece.at(-1)
    if (typeof part === 'string' && typeof last === 'string')
      piece[piece.length - 1] = last + part
    else piece.push(part)
  }
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i] ?? ''
    if (char === '*') pieces.push([])
    else if (char === '?')
      throw new Error(
        `a ? is no single character in every language, use * instead: ${glob}`,
      )
    else if (char === '\\') put(glob[(i += 1)] ?? '\\')
    else if (char === '[') {
      const { isNot, chars, end } = readClass(glob, i + 1)
      // In JSON a line end is `\\n` and a tab `\\t`: a word at the start of a line
      // has a letter before it, which such a class would not take.
      if ((isNot || /[^A-Za-z0-9-]/.test(chars)) && end + 1 < glob.length)
        throw new Error(
          `what stands between words can only end a pattern: ${glob}`,
        )
      put({ isNot, chars })
      i = end
    } else put(char)
  }
  const filled = pieces.filter(piece => piece.length > 0)
  if (filled.length === 0)
    throw new Error('an empty pattern is found everywhere')
  if (filled.length > 2)
    throw new Error(
      `one * inside a pattern at most, a shell takes too long over more: ${glob}`,
    )
  return filled
}

const literal = (text: string): string =>
  text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
const inClass = (chars: string): string => chars.replace(/[\\\]^-]/g, '\\$&')
const compiled = new Map<string, RegExp[]>()

const compile = (glob: string): RegExp[] => {
  const known = compiled.get(glob)
  if (known) return known
  const made = parse(glob).map(
    piece =>
      new RegExp(
        piece
          .map(part =>
            typeof part === 'string'
              ? literal(part)
              : `[${part.isNot ? '^' : ''}${inClass(part.chars)}]`,
          )
          .join(''),
        'gu',
      ),
  )
  compiled.set(glob, made)
  return made
}

/**
 * One piece after the other, each as early as it can be: that finds a pattern
 * wherever there is one, in one walk over the text.
 */
const isFound = (glob: string, text: string): boolean => {
  let at = 0
  return compile(glob).every(piece => {
    piece.lastIndex = at
    const isThere = piece.test(text)
    at = piece.lastIndex
    return isThere
  })
}

/** Whether one of the patterns is found anywhere in the text. */
export const isIn = (
  globs: readonly string[] | undefined,
  text: string,
): boolean => (globs ?? []).some(glob => isFound(glob, text))

const ORDINARY = /[A-Za-z0-9_./:@%+,=]/
const escaped = (text: string): string =>
  [...text]
    .map(char =>
      ORDINARY.test(char) ? char : char === '\n' ? "'\n'" : `\\${char}`,
    )
    .join('')

/** The pattern as a shell's `case` takes it. */
export const toShell = (glob: string): string =>
  parse(glob)
    .map(piece =>
      piece
        .map(part =>
          typeof part === 'string'
            ? escaped(part)
            : `[${part.isNot ? '!' : ''}${escaped(part.chars)}]`,
        )
        .join(''),
    )
    .join('*')
