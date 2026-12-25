// What the mod has to know from outside: the folders, the registry, the hooks in
// force and the files behind them.
import type { EngineInterface, PluginRegisterInput } from 'claude-code'
import type { Check, Hook } from './decide'
import { commandOf } from './gate'
import { type Registry, readRegistry } from './registry'

type Handler = {
  type?: string
  command?: string
  args?: readonly string[]
  shell?: string
  if?: string
  url?: string
  prompt?: string
}
type Entry = { matcher?: string; hooks?: Handler[] }
type Table = Record<string, Entry[]>
type Stamped<T> = { stamp: string; value: T }
export type Dated = Registry & { writtenAt: number; stamp: string }

const hookOf = (
  event: string,
  matcher: string | undefined,
  x: Handler,
  from?: string,
  isOwn = false,
): Hook => ({
  event,
  isOwn,
  hasIf: x.if !== undefined,
  command: [x.command ?? x.url ?? x.prompt ?? '?', ...(x.args ?? [])].join(' '),
  isShell:
    x.command !== undefined && x.args === undefined && x.shell !== 'powershell',
  ...(from === undefined ? {} : { from }),
  ...(matcher === undefined ? {} : { matcher }),
})
const hooksOf = (table: Table, from?: string, isOwn = false): Hook[] =>
  Object.entries(table).flatMap(([event, entries]) =>
    entries.flatMap(entry =>
      (entry.hooks ?? []).map(x =>
        hookOf(event, entry.matcher, x, from, isOwn),
      ),
    ),
  )

/**
 * The plugins whose hooks were read, by name; no hooks for one that could not be.
 */
const plugins = new Map<string, { root: string | undefined; hooks: Hook[] }>()
let registry: Stamped<Dated> | undefined
let folders:
  { settings: string | undefined; home: string | undefined } | undefined
const digests = new Map<string, Stamped<string>>()
const PIECE = 4 << 20

const isAbsolute = (path: string | undefined): path is string =>
  path !== undefined && /^(\/|[A-Za-z]:[\\/])/.test(path)

/**
 * The person's home and settings folders; undefined for one not known by an
 * absolute path, which would be read from the project instead.
 */
async function foldersOf(
  $: EngineInterface,
): Promise<{ settings: string | undefined; home: string | undefined }> {
  if (folders) return folders
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  const settings =
    (await $.env.get('CLAUDE_CONFIG_DIR')) ??
    (isAbsolute(home) ? `${home}/.claude` : undefined)
  folders = {
    settings: isAbsolute(settings) ? settings : undefined,
    home: isAbsolute(home) ? home : undefined,
  }
  return folders
}

/**
 * The settings folder as the gates and the settings name it, `~/` for the home, so
 * that both can move to another machine; undefined without one.
 */
export async function placeOf($: EngineInterface): Promise<string | undefined> {
  const { settings, home } = await foldersOf($)
  return settings !== undefined &&
    home !== undefined &&
    settings.startsWith(`${home}/`)
    ? `~${settings.slice(home.length)}`
    : settings
}

/** A path as the file system takes it. */
export async function realOf(
  $: EngineInterface,
  path: string,
): Promise<string> {
  return path.startsWith('~/')
    ? `${(await foldersOf($)).home ?? '~'}${path.slice(1)}`
    : path
}

/** Size and time of a file, and that time; undefined for anything else. */
export async function stampOf(
  $: EngineInterface,
  path: string,
): Promise<{ stamp: string; at: number } | undefined> {
  const stat = await $.fs.stat(path).catch(() => undefined)
  return stat?.kind === 'file'
    ? { stamp: `${stat.size}:${stat.mtimeMs}`, at: stat.mtimeMs }
    : undefined
}

/**
 * The person's own registry, or undefined while there is none. A file of that name
 * in a project is never read.
 */
export async function registryOf(
  $: EngineInterface,
): Promise<Dated | undefined> {
  const { settings } = await foldersOf($)
  const path = `${settings}/only-when.json`
  const stat = settings === undefined ? undefined : await stampOf($, path)
  if (!stat) return undefined
  if (registry?.stamp !== stat.stamp)
    registry = {
      stamp: stat.stamp,
      value: {
        ...readRegistry(await $.fs.read(path)),
        writtenAt: stat.at,
        stamp: stat.stamp,
      },
    }
  return registry.value
}

/** Records a plugin that was let in, with the hooks it ships. */
export const addPlugin = (e: PluginRegisterInput): void => {
  plugins.set(e.name, {
    root: e.root,
    hooks: e.provides.hooks.map(x => hookOf(x.event, x.matcher, x, e.name)),
  })
}

type Installed = { plugins: Record<string, { installPath: string }[]> }

/**
 * A plugin loaded before this mod is never announced to it: read its hooks where
 * the installer put them.
 */
async function readInstalled(
  $: EngineInterface,
  name: string,
): Promise<{ root: string | undefined; hooks: Hook[] }> {
  const { settings } = await foldersOf($)
  const { plugins: all } = JSON.parse(
    await $.fs.read(`${settings}/plugins/installed_plugins.json`),
  ) as Installed
  const [copy] = Object.entries(all).flatMap(([key, copies]) =>
    key.split('@')[0] === name ? copies : [],
  )
  if (!copy) return { root: undefined, hooks: [] }
  const { hooks = {} } = JSON.parse(
    await $.fs.read(`${copy.installPath}/hooks/hooks.json`),
  ) as { hooks?: Table }
  return { root: copy.installPath, hooks: hooksOf(hooks, name) }
}

async function pluginHooks($: EngineInterface): Promise<Hook[]> {
  const { value: all = [] } = await $.state.get({
    plugin: 'engine',
    key: 'plugins',
  })
  const on = all.filter(
    x =>
      x.state !== 'disabled' &&
      x.scope !== 'builtin' &&
      x.name !== $.plugin.name,
  )
  for (const { name } of on) {
    if (!plugins.has(name))
      plugins.set(
        name,
        await readInstalled($, name).catch(() => ({
          root: undefined,
          hooks: [],
        })),
      )
  }
  return on.flatMap(({ name }) => plugins.get(name)?.hooks ?? [])
}

/**
 * The hooks the person and the project wrote. Managed ones stand above every mod:
 * they are not seen here.
 */
async function settingsHooks($: EngineInterface): Promise<Hook[]> {
  const [own, ...others] = await Promise.all(
    (['user', 'project', 'local', 'flag'] as const).map(source =>
      $.settings.read({ key: 'hooks', source }),
    ),
  )
  return [
    ...hooksOf((own ?? {}) as Table, undefined, true),
    ...others.flatMap(table => hooksOf((table ?? {}) as Table)),
  ]
}

/**
 * Every hook on tool calls that can be listed. Those an agent, a skill or the
 * program that runs the session brings cannot: they are not counted.
 */
export async function hooksInForce($: EngineInterface): Promise<Hook[]> {
  if ((await $.settings.read({ key: 'disableAllHooks' })) === true) return []
  const hooks = [...(await settingsHooks($)), ...(await pluginHooks($))]
  return hooks.filter(
    hook => hook.event === 'PreToolUse' || hook.event === 'PostToolUse',
  )
}

/**
 * The description of a hook, whether a gate stands in front of it or not. `place`:
 * the settings folder.
 */
export const checkOf = (
  hook: Hook,
  checks: readonly Check[],
  place: string,
): Check | undefined =>
  checks.find(
    check =>
      check.event === hook.event &&
      hook.from === undefined &&
      (check.run === hook.command || commandOf(check, place) === hook.command),
  )

/**
 * The script a command starts, or else its program, without the folders. The rest
 * of a command can hold a password, and what `/only-when` prints is shown to
 * others.
 */
const scriptOf = (command: string): string =>
  /[\w.-]+\.(?:[cm]?[jt]s|py|sh|bash|zsh|rb|pl|php)(?=["'\s;)]|$)/.exec(
    command,
  )?.[0] ??
  /^[\w.~/-]+(?=\s|$)/.exec(command)?.[0].replace(/^.*\//, '') ??
  'a command'

/**
 * What a command that nobody described is counted by: its script, and a mark that
 * tells it from others without saying what is in it.
 */
const labels = new Map<string, string>()
async function labelOf(command: string): Promise<string> {
  const known = labels.get(command)
  if (known !== undefined) return known
  const bytes = Uint8Array.from(new TextEncoder().encode(command))
  const label = `${scriptOf(command)}\n${(await sha256Of(bytes)).slice(0, 12)}`
  labels.set(command, label)
  return label
}

/** A hook under the name it is counted by, with its description if it has one. */
export async function runOf(
  $: EngineInterface,
  hook: Hook,
  checks: readonly Check[],
): Promise<{ key: string; run: string; check: Check | undefined }> {
  const check = checkOf(hook, checks, (await placeOf($)) ?? '')
  return check
    ? { key: check.name, run: check.run, check }
    : {
        key: `${hook.from ?? ''}\n${hook.event}\n${await labelOf(hook.command)}`,
        run: hook.command,
        check,
      }
}

const sha256Of = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(x => x.toString(16).padStart(2, '0'))
    .join('')

/** The whole file, piece by piece: the engine hands out so many bytes at a time. */
async function bytesOf(
  $: EngineInterface,
  path: string,
): Promise<Uint8Array<ArrayBuffer>> {
  let whole = new Uint8Array()
  for (;;) {
    const { base64 } = await $.fs.read(path, {
      as: 'bytes',
      offset: whole.length,
      length: PIECE,
    })
    const piece = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
    const longer = new Uint8Array(whole.length + piece.length)
    longer.set(whole)
    longer.set(piece, whole.length)
    whole = longer
    if (piece.length < PIECE) return whole
  }
}

/** A file's SHA-256, read again only when its size or time moved, and that time. */
async function digestOf(
  $: EngineInterface,
  path: string,
): Promise<{ digest: string; at: number } | undefined> {
  const stat = await stampOf($, path)
  if (!stat) return undefined
  const known = digests.get(path)
  if (known?.stamp === stat.stamp) return { digest: known.value, at: stat.at }
  const digest = await sha256Of(await bytesOf($, path))
  digests.set(path, { stamp: stat.stamp, value: digest })
  return { digest, at: stat.at }
}

/**
 * Whether the files of a hook are as they were described, and when the latest of
 * them was written.
 */
export async function filesOf(
  $: EngineInterface,
  check: Check,
): Promise<{ isSame: boolean; latest: number }> {
  const found = await Promise.all(
    Object.entries(check.files ?? {}).map(async ([path, digest]) => {
      const file = await digestOf($, await realOf($, path))
      return { isSame: file?.digest === digest, at: file?.at ?? 0 }
    }),
  )
  return {
    isSame: found.every(x => x.isSame),
    latest: Math.max(0, ...found.map(x => x.at)),
  }
}

/**
 * Whether there is a file a condition waits for; `*` leaves out names that start
 * with a dot, as in a shell.
 */
export async function isPresent(
  $: EngineInterface,
  wanted: string,
  cwd: string,
): Promise<boolean> {
  const path = await realOf(
    $,
    wanted.replace(/^\{cwd\}/, () => cwd),
  )
  if (!wanted.includes('*')) return $.fs.exists(path)
  const cut = path.lastIndexOf('/')
  const [first = '', last = ''] = path.slice(cut + 1).split('*')
  const folder = path.slice(0, cut) || '/'
  const entries = await $.fs.list(folder).catch(() => undefined)
  // One that is there and cannot be listed may hold the file.
  if (!entries) return $.fs.exists(folder)
  return entries.some(
    ({ name }) =>
      name.startsWith(first) &&
      name.endsWith(last) &&
      name.length >= first.length + last.length &&
      !(first === '' && name.startsWith('.')),
  )
}
