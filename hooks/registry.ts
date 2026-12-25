// Pure: `only-when.json` as text, read into what the mod works with. Anything not
// as it should be, and the whole file is put aside with the reason.
import type { Check, Mode, When } from './decide'
import { parse } from './glob'

/**
 * Something to do on a schedule, by one open session for all of them. `every` is a
 * number with s, m or h. What it prints is shown to the person.
 */
export type Job = { name: string; every: string; run: string }
/**
 * `shadow`: every hook runs on every call, and the mod asks those that would have
 * slept. `on`: the gates of the checks that are not in shadow mode themselves let
 * their hooks sleep. `problem`: the file is there and could not be used.
 */
export type Registry = {
  mode: Mode
  checks: readonly Check[]
  jobs: readonly Job[]
  problem?: string
}

type Loose = Readonly<Record<string, unknown>>
const isRecord = (x: unknown): x is Loose =>
  typeof x === 'object' && x !== null && !Array.isArray(x)
const isMode = (x: unknown): x is Mode => x === 'shadow' || x === 'on'
const isTexts = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every(one => typeof one === 'string')

const NAME = /^[a-z0-9][a-z0-9-]*$/
const ROOTED = /^(~\/|\/|[A-Za-z]:[\\/])[^*\n]+$/

/** `*` in the last part of a path alone, and once: more is a search. */
const isPath = (path: string): boolean =>
  /^(\{cwd\}\/|~\/|\/)[^*\n]*\*?[^*/\n]*$/.test(path)

/**
 * What each kind of condition takes; the answer is what is wrong with an entry, or
 * nothing.
 */
const KINDS: Readonly<
  Record<keyof When, (entry: string) => string | undefined>
> = {
  input: entry => patternFault(entry),
  cwd: entry => patternFault(entry),
  tool: entry =>
    /^[\w-]+\*?$/.test(entry)
      ? undefined
      : `has a "tool" that is no tool name with a * at most at its end: ${entry}`,
  agent: entry =>
    /^[\w.: -]+\*?$/.test(entry)
      ? undefined
      : `has an "agent" that is no agent type with a * at most at its end: ${entry}`,
  mode: entry =>
    /^\w+$/.test(entry)
      ? undefined
      : `has a "mode" that is no permission mode: ${entry}`,
  file: entry =>
    isPath(entry)
      ? undefined
      : `has a "file" that does not start with {cwd}/, ~/ or /, or has more than one * in its last part: ${entry}`,
}

const patternFault = (glob: string): string | undefined => {
  try {
    parse(glob)
    return undefined
  } catch (error) {
    return `has a pattern that cannot be used: ${error instanceof Error ? error.message : glob}`
  }
}

/** What is wrong with a description; undefined when nothing is. */
const faultOf = (check: unknown): string | undefined => {
  if (!isRecord(check)) return 'is no object'
  const { name, event, run, when, files = {}, mode, ...rest } = check
  if (typeof name !== 'string' || !NAME.test(name))
    return 'needs a "name" of small letters, digits and dashes'
  if (event !== 'PreToolUse' && event !== 'PostToolUse')
    return 'needs "event": "PreToolUse" or "PostToolUse"'
  if (typeof run !== 'string' || run.trim() === '')
    return 'needs "run", the command of the hook'
  if (mode !== undefined && !isMode(mode))
    return 'has a "mode" that is neither "shadow" nor "on"'
  const [strange] = Object.keys(rest)
  if (strange !== undefined) return `has a key nobody reads: ${strange}`
  if (!isRecord(when)) return 'needs a "when"'
  for (const [kind, entries] of Object.entries(when)) {
    if (!(kind in KINDS) || !isTexts(entries))
      return `has a "when" with something else than lists of ${Object.keys(KINDS).join(', ')}: ${kind}`
    const fault = entries
      .map(KINDS[kind as keyof When])
      .find(x => x !== undefined)
    if (fault !== undefined) return fault
  }
  if (!isRecord(files))
    return 'has "files" that are no paths with their SHA-256'
  for (const [path, digest] of Object.entries(files)) {
    if (!ROOTED.test(path)) return `has a file without its whole path: ${path}`
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))
      return `has a file without its SHA-256: ${path}`
  }
  return undefined
}

const nothing = (problem: string): Registry => ({
  mode: 'shadow',
  checks: [],
  jobs: [],
  problem,
})

export const readRegistry = (text: string): Registry => {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return nothing('it is no JSON')
  }
  if (!isRecord(file)) return nothing('it holds no object')
  const { mode = 'shadow', checks = [], jobs = [], ...rest } = file
  const [strange] = Object.keys(rest)
  if (strange !== undefined)
    return nothing(`it has a key nobody reads: ${strange}`)
  if (!isMode(mode)) return nothing('"mode" is "shadow" or "on"')
  if (!Array.isArray(checks) || !Array.isArray(jobs))
    return nothing('"checks" and "jobs" are lists')
  for (const [i, check] of checks.entries()) {
    const fault = faultOf(check)
    if (fault !== undefined) return nothing(`check ${i + 1} ${fault}`)
    const { name, event, run } = check as Check
    for (const other of checks.slice(0, i) as Check[]) {
      if (other.name === name) return nothing(`two checks are named ${name}`)
      if (other.event === event && other.run === run)
        return nothing(
          `${other.name} and ${name} describe one hook: put both conditions into one`,
        )
    }
  }
  for (const [i, job] of jobs.entries()) {
    if (
      !isRecord(job) ||
      ![job.name, job.every, job.run].every(x => typeof x === 'string') ||
      Object.keys(job).length > 3
    )
      return nothing(
        `job ${i + 1} needs "name", "every" and "run", and nothing else`,
      )
    if (jobs.slice(0, i).some(other => (other as Job).name === job.name))
      return nothing(`two jobs are named ${String(job.name)}`)
  }
  return {
    mode,
    checks: checks as Check[],
    jobs: jobs as Job[],
  }
}
