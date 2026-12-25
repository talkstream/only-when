// A value all sessions share, changed by one of them at a time.
import type { EngineInterface } from 'claude-code'

/**
 * Changes the value under `key` as `next` says; undefined from it leaves the value
 * alone. Another session's write in between is met by asking `next` again about
 * what that session left. Answers whether something was written.
 */
export async function change<T>(
  $: EngineInterface,
  key: string,
  next: (held: T | undefined) => T | undefined,
): Promise<boolean> {
  for (let tries = 0; tries < 5; tries += 1) {
    const held = await $.store.get(key, { isVersioned: true })
    const value = next(held.value as T | undefined)
    if (value === undefined) return false
    const { isSet } = await $.store.set(key, value, { ifVersion: held.version })
    if (isSet) return true
  }
  return false
}
