// The proof of a condition: a hook that would sleep through a call is asked about
// it all the same, beside the call, and must have nothing to say.
import type { EngineInterface } from 'claude-code'
import type { Check } from './decide'
import { change } from './shared'

const KEY = 'missed'
/** How long a hook may take to answer. */
const LIMIT_MS = 60_000
/**
 * The same where nobody is at the prompt: a `claude -p` ends only when all that was
 * begun has.
 */
const HURRIED_MS = 5000

/**
 * A call a hook had something to say about and would have slept through. `when`:
 * the condition it had then; a corrected one is a new start.
 */
export type Miss = { check: string; when: string; call: string; said: string }

const conditionOf = (check: Check): string => JSON.stringify(check.when)

/**
 * What a hook's exit code and output come to, for the engine: undefined for
 * silence. Words without JSON are shown to nobody.
 */
export const wordOf = ({
  exitCode,
  stdout,
  stderr,
}: {
  exitCode: number
  stdout: string
  stderr: string
}): string | undefined => {
  if (exitCode !== 0)
    return `exit code ${exitCode}: ${stderr.trim()}`.slice(0, 120)
  let answer: unknown
  try {
    answer = JSON.parse(stdout)
  } catch {
    // `{"async": true}` comes first on a line of its own; what follows it is an
    // answer, too.
    return /^\s*\{/.test(stdout) ? stdout.trim().slice(0, 120) : undefined
  }
  if (typeof answer !== 'object' || answer === null) return undefined
  const words = Object.entries(answer).filter(
    ([key, value]) =>
      !(key === 'suppressOutput' || (key === 'continue' && value === true)),
  )
  return words.length === 0 ? undefined : stdout.trim().slice(0, 120)
}

/**
 * The misses of this session that are not in the store yet, and the hooks that are
 * still answering.
 */
let unsaved: Miss[] = []
const answering = new Set<string>()

const isOf = (check: Check, miss: Miss): boolean =>
  check.name === miss.check && conditionOf(check) === miss.when

/**
 * One miss for each condition is enough to open a gate, and stays until the
 * condition is another: later ones push none out.
 */
async function save($: EngineInterface): Promise<void> {
  if (unsaved.length === 0) return
  const mine = unsaved
  const isKept = await change<Miss[]>($, KEY, (held = []) => [
    ...held,
    ...mine.filter(
      miss => !held.some(x => x.check === miss.check && x.when === miss.when),
    ),
  ]).catch(() => false)
  if (isKept) unsaved = unsaved.filter(miss => !mine.includes(miss))
}

/**
 * Takes a hook to ask it, for this call alone: not while it is still answering
 * another, nor once it missed a call. Whoever takes one calls `prove`.
 */
export async function take($: EngineInterface, check: Check): Promise<boolean> {
  const misses = await missesOf($, [check])
  if (misses?.length !== 0 || answering.has(check.name)) return false
  answering.add(check.name)
  return true
}

/**
 * Asks a hook about a call that is over or under way, outside of it. What it says
 * goes nowhere but into the list of misses.
 */
export async function prove(
  $: EngineInterface,
  check: Check,
  call: { id: string; cwd: string; stdin: string },
  isHurried: boolean,
): Promise<void> {
  try {
    // What the engine sets for this mod is not the hook's.
    const {
      CLAUDE_PLUGIN_ROOT: _,
      CLAUDE_PLUGIN_DATA: __,
      ...env
    } = await $.process.hookEnv()
    const said = wordOf(
      await $.process.run(['/bin/sh', '-c', check.run], {
        stdin: call.stdin,
        cwd: call.cwd,
        env,
        timeoutMs: isHurried ? HURRIED_MS : LIMIT_MS,
      }),
    )
    if (said !== undefined)
      unsaved.push({
        check: check.name,
        when: conditionOf(check),
        call: call.id,
        said,
      })
  } finally {
    answering.delete(check.name)
  }
  await save($)
}

/**
 * The misses that still stand: those of conditions that were not corrected since.
 * Undefined when the store cannot be read: that is not the same as none.
 */
export async function missesOf(
  $: EngineInterface,
  checks: readonly Check[],
): Promise<Miss[] | undefined> {
  await save($)
  let held: Miss[]
  try {
    held = ((await $.store.get(KEY)) ?? []) as Miss[]
  } catch {
    return undefined
  }
  return [...held, ...unsaved].filter(miss =>
    checks.some(check => isOf(check, miss)),
  )
}
