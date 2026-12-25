// Keeps the gates true to the registry. A gate asks by itself whether the registry,
// the settings or its hook's files are newer than it is, and steps aside if so;
// what it cannot see, such as an older file put in the place of a script, is seen
// here.
import type { EngineInterface } from 'claude-code'
import type { Check, Hook } from './decide'
import { FOLDER, commandOf, gateOf, openGate } from './gate'
import type { Miss } from './prove'
import {
  type Dated,
  checkOf,
  filesOf,
  placeOf,
  realOf,
  registryOf,
  stampOf,
} from './world'

/**
 * How a described hook of the person's own settings stands. `why`: what keeps it
 * awake. `isInPlace`: its command in the settings asks the gate. `isStuck`: a gate
 * is there that could be neither opened nor taken away.
 */
export type CheckState = {
  check: Check
  hooks: Hook[]
  isInPlace: boolean
  isStuck?: boolean
  why?: string
}

async function textAt(
  $: EngineInterface,
  path: string,
): Promise<{ text: string; at: number } | undefined> {
  const stat = await stampOf($, path)
  return stat ? { text: await $.fs.read(path), at: stat.at } : undefined
}

/**
 * Puts a text there in one step: a shell that is reading the file finds the old one
 * or the new one, never a half.
 */
async function put(
  $: EngineInterface,
  folder: string,
  name: string,
  text: string,
): Promise<void> {
  const draft = `${folder}/.${name}.${crypto.randomUUID()}`
  await $.fs.write(draft, text)
  try {
    await $.fs.rename(draft, `${folder}/${name}`)
  } catch (error) {
    await $.fs.remove(draft).catch(() => undefined)
    throw error
  }
}

/** Opens a gate that is there; one that never was needs nothing. */
async function open(
  $: EngineInterface,
  folder: string,
  name: string,
  why: string,
): Promise<void> {
  const held = await textAt($, `${folder}/${name}`)
  if (held && held.text !== openGate(why))
    await put($, folder, name, openGate(why))
}

/**
 * A gate that cannot be opened is taken away: without one the hook runs. Answers
 * whether it is gone. (A shell that just looked and then finds none ends without
 * the hook. That is a moment, once, against a gate that would stay shut.)
 */
async function takeAway($: EngineInterface, path: string): Promise<boolean> {
  await $.fs.remove(path).catch(() => undefined)
  return (await stampOf($, path)) === undefined
}

/**
 * A shell compares whole seconds on some systems: a gate of the same second is not
 * newer.
 */
const second = (at: number): number => Math.floor(at / 1000)

/**
 * Writes, renews or opens the gate of every described hook of the person's own
 * settings, and opens those nobody describes any more. Misses that could not be
 * read open them all.
 */
export async function keepGates(
  $: EngineInterface,
  registry: Dated | undefined,
  hooks: readonly Hook[],
  misses: readonly Miss[] | undefined,
): Promise<CheckState[]> {
  const place = await placeOf($)
  if (place === undefined) return []
  const folder = await realOf($, `${place}/${FOLDER}`)
  const checks = registry?.checks ?? []
  for (const { name, kind } of await $.fs.list(folder).catch(() => [])) {
    if (
      kind === 'file' &&
      !name.startsWith('.') &&
      !checks.some(check => check.name === name)
    )
      await open($, folder, name, 'nobody describes it').catch(() =>
        takeAway($, `${folder}/${name}`),
      )
  }
  const states: CheckState[] = []
  for (const check of checks) {
    const mine = hooks.filter(
      hook =>
        hook.isOwn &&
        hook.isShell &&
        checkOf(hook, [check], place) !== undefined,
    )
    const isForeign = hooks.some(
      hook =>
        hook.command.includes(`${FOLDER}/${check.name}'`) &&
        !mine.includes(hook),
    )
    let isStuck = false
    // A session that does not have the hook leaves its gate to one that does.
    const why =
      mine.length === 0 && !isForeign
        ? undefined
        : await keepOne(
            $,
            folder,
            check,
            mine,
            isForeign
              ? 'the settings name its gate in front of another command'
              : mine.some(hook => hook.hasIf)
                ? 'its entry has an "if", which says when it runs: take that out and put the words into "when"'
                : misses === undefined
                  ? 'whether it would have missed a call cannot be read'
                  : misses.some(miss => miss.check === check.name)
                    ? 'it would have missed a call'
                    : undefined,
            registry,
          ).catch(async (error: unknown) => {
            isStuck = !(await takeAway($, `${folder}/${check.name}`))
            return `its gate cannot be kept: ${error instanceof Error ? error.message : 'unknown'}`
          })
    states.push({
      check,
      hooks: mine,
      isInPlace:
        mine.length > 0 &&
        mine.every(hook => hook.command === commandOf(check, place)),
      ...(isStuck ? { isStuck } : {}),
      ...(why === undefined ? {} : { why }),
    })
  }
  return states
}

/** Closes or opens one gate; the answer is why it stays open. */
async function keepOne(
  $: EngineInterface,
  folder: string,
  check: Check,
  mine: readonly Hook[],
  doubt: string | undefined,
  registry: Dated | undefined,
): Promise<string | undefined> {
  const place = (await placeOf($)) ?? ''
  const isShort =
    check.event === 'PreToolUse' && mine.every(hook => hook.matcher === 'Bash')
  const text = gateOf(check, place, isShort)
  const files = await filesOf($, check).catch(() => ({
    isSame: false,
    latest: 0,
  }))
  const why =
    text === undefined
      ? 'described without a condition'
      : (doubt ??
        (check.files === undefined
          ? 'it names no "files": nobody would notice when its script changes'
          : !files.isSame
            ? 'a file of it is not as it was described, or cannot be read'
            : registry?.mode !== 'on' || check.mode === 'shadow'
              ? 'shadow mode'
              : undefined))
  if (text === undefined || why !== undefined) {
    await open($, folder, check.name, why ?? '')
    return why
  }
  return close($, folder, check, text, registry?.stamp)
}

async function close(
  $: EngineInterface,
  folder: string,
  check: Check,
  text: string,
  stamp: string | undefined,
): Promise<string | undefined> {
  const settings = await stampOf($, folder.replace(/[^/]+$/, 'settings.json'))
  const registry = await registryOf($)
  const files = await filesOf($, check)
  const latest = Math.max(
    settings?.at ?? 0,
    registry?.writtenAt ?? 0,
    files.latest,
  )
  // No gate can be newer than that, and each look would write it again.
  if (second(latest) > second(await $.clock.now())) {
    const why =
      'the registry, the settings or a file of it is dated in the future'
    await open($, folder, check.name, why)
    return why
  }
  const held = await textAt($, `${folder}/${check.name}`)
  if (held?.text === text && second(held.at) > second(latest)) return undefined
  await put($, folder, check.name, text)
  // What changed while the gate was being written is older than the gate now.
  if (
    (await registryOf($))?.stamp === stamp &&
    (await filesOf($, check)).isSame
  )
    return undefined
  const why = 'something changed while its gate was being written'
  await open($, folder, check.name, why)
  return why
}
