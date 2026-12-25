// Pure: which hooks a call reaches, and which of them have something to say about
// it.
import { isIn } from './glob'

export type Mode = 'shadow' | 'on'

/**
 * When a hook can have something to say. The kinds, and the entries of a kind, are
 * joined by "or".
 */
export type When = {
  /**
   * Shell patterns looked for anywhere in the tool's input as JSON text, as a hook
   * reads it: the command, a path, a file's new content; after the call, in what
   * the tool answered too. In that text a line end is the two characters `\\n` and
   * a quote is `\\"`.
   */
  input?: string[]
  /**
   * Tool names, for a hook whose matcher takes in several; a trailing `*` matches a
   * prefix.
   */
  tool?: string[]
  /**
   * Shell patterns looked for anywhere in the path of the folder the call is made
   * from.
   */
  cwd?: string[]
  /** Permission modes (`plan`). */
  mode?: string[]
  /** Agent types; a trailing `*` matches a prefix. */
  agent?: string[]
  /**
   * Files whose presence wakes the hook; `{cwd}/`, `~/` or `/` at the start, one
   * `*` in the last part.
   */
  file?: string[]
}

/**
 * One hook the person described. `run` is its command as it was before a gate stood
 * in front of it. `files`: the script and every
 * file it calls, each with its SHA-256.
 */
export type Check = {
  name: string
  event: string
  run: string
  when: When
  files?: Record<string, string>
  /** `shadow`: its hook never sleeps, whatever the mode of the others. */
  mode?: Mode
}
/**
 * One hook in force. `command` is what the settings say; `isShell` is false for one
 * that is no command line for `sh`, `isOwn` true for one of the person's own
 * settings.
 */
export type Hook = {
  event: string
  isOwn: boolean
  /** Its entry has an `if`: Claude Code starts it by that rule. */
  hasIf: boolean
  command: string
  isShell: boolean
  from?: string
  matcher?: string
}
export type Call = {
  event: string
  tool: string
  text: string
  cwd: string
  mode?: string
  agent?: string
}

/**
 * A longer text is not looked through: a shell would take too long over it, and the
 * hook is simply run.
 */
export const LONGEST = 20_000

const LIST = /^[\w\- ,|]+$/
/**
 * Two tools are matched under a second name as well: a Monitor command by the hooks
 * on Bash, an agent by its older name.
 */
const SECOND: Readonly<Record<string, string>> = {
  Monitor: 'Bash',
  Agent: 'Task',
}

/**
 * The documented matcher rules: everything, an exact name or a list of them, else
 * an unanchored regular expression.
 */
export const matches = (matcher: string | undefined, tool: string): boolean => {
  if (matcher === undefined || matcher === '' || matcher === '*') return true
  const names = [tool, ...(SECOND[tool] === undefined ? [] : [SECOND[tool]])]
  if (LIST.test(matcher))
    return matcher.split(/[|,]/).some(name => names.includes(name.trim()))
  try {
    const pattern = new RegExp(matcher)
    return names.some(name => pattern.test(name))
  } catch {
    return true
  }
}

const named = (name: string, wanted: string): boolean =>
  wanted.endsWith('*') ? name.startsWith(wanted.slice(0, -1)) : name === wanted
/**
 * A tool in a condition means what it means in a matcher: `Bash` holds for a
 * Monitor command, too.
 */
export const toolsOf = (wanted: string): string[] => [
  wanted,
  ...Object.keys(SECOND).filter(tool => named(SECOND[tool] ?? '', wanted)),
]
export const isEmpty = (when: When): boolean =>
  Object.values(when).every(kind => kind.length === 0)

/**
 * Whether a described hook has to run on this call. `present`: the files of its
 * condition that are there.
 */
export const isNeeded = (
  { when }: Check,
  call: Call,
  present: ReadonlySet<string>,
): boolean =>
  isEmpty(when) ||
  call.text.length > LONGEST ||
  isIn(when.input, call.text) ||
  (when.tool ?? []).flatMap(toolsOf).some(wanted => named(call.tool, wanted)) ||
  isIn(when.cwd, JSON.stringify(call.cwd)) ||
  (when.mode ?? []).some(
    mode => call.mode === undefined || call.mode === mode,
  ) ||
  (when.agent ?? []).some(
    wanted => call.agent !== undefined && named(call.agent, wanted),
  ) ||
  (when.file ?? []).some(path => present.has(path))
