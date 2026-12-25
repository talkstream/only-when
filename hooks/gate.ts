// A gate: a small file of `sh` that stands in front of one hook and lets it sleep
// on a call its condition does not hold for. Claude Code starts a shell for a
// command hook anyway, so asking the gate costs a few milliseconds and saves the
// hook's own start. A gate ends the shell, or gives the input back and steps aside,
// and the command in the settings goes on as written.
import { type Check, LONGEST, isEmpty, toolsOf } from './decide'
import { toShell } from './glob'

/** The folder of the gates, in the settings folder. */
export const FOLDER = 'only-when.d'

export const quoted = (text: string): string =>
  `'${text.replaceAll("'", `'\\''`)}'`
/**
 * A path for the shell: `{cwd}` is where a hook starts, `~` the home, and a `*` is
 * left to match.
 */
const pathOf = (path: string): string =>
  path
    .replace(/^\{cwd\}\//, './')
    .split('*')
    .map((part, i) =>
      i === 0 && part.startsWith('~/')
        ? `"$HOME"${quoted(part.slice(1))}`
        : part === ''
          ? ''
          : quoted(part),
    )
    .join('*')

/**
 * What the settings say for a hook behind its gate. `place`: the settings folder.
 */
export const commandOf = (
  { name, run }: Pick<Check, 'name' | 'run'>,
  place: string,
): string => {
  const gate = pathOf(`${place}/${FOLDER}/${name}`)
  return `[ -r ${gate} ] && . ${gate}; ${run}`
}

/**
 * What stands in the place of a gate that lets nothing sleep. It is not removed: a
 * shell may be about to read it.
 */
export const openGate = (why: string): string =>
  `# Every call reaches the hook: ${why.replaceAll('\n', ' ')}.\nreturn 0\n`

const field = (name: string, value: string): string =>
  value.endsWith('*')
    ? `*${quoted(`"${name}":"${value.slice(0, -1)}`)}*`
    : `*${quoted(`"${name}":"${value}"`)}*`

/**
 * The input is one object on one line and names these, one after the other: the
 * form the patterns of a gate are written for. Any other wakes the hook.
 */
const isKnownBy = (names: readonly string[]): string =>
  `case "$_ow_i" in '{"'*${names.map(quoted).join('*')}*'}') ;; *) _ow_w=1;; esac`

/** A file is there; so may be one in a folder that cannot be listed. */
const looksFor = (path: string): string[] => {
  const look = `for _ow_f in ${pathOf(path)}; do [ -e "$_ow_f" ] && _ow_w=1; done`
  if (!path.includes('*')) return [look]
  const folder = pathOf(path.slice(0, path.lastIndexOf('/')) || '/')
  return [look, `[ ! -e ${folder} ] || [ -r ${folder} ] || _ow_w=1`]
}

/**
 * The text of a hook's gate; undefined for one described without a condition.
 * `place` is the settings folder, `~/` for the home. `isShort`: the input is a
 * command, short enough to be read by the shell itself, which takes it a byte at a
 * time.
 */
export const gateOf = (
  { name, event, run, when, files = {} }: Check,
  place: string,
  isShort: boolean,
): string | undefined => {
  if (isEmpty(when)) return undefined
  const {
    input = [],
    tool = [],
    cwd = [],
    mode = [],
    agent = [],
    file = [],
  } = when
  const words = [
    ...tool.flatMap(toolsOf).map(x => field('tool_name', x)),
    ...mode.map(x => field('permission_mode', x)),
    ...agent.map(x => field('agent_type', x)),
    ...cwd.map(x => `*'"cwd":"'*${toShell(x)}*`),
    ...input.map(x => `*'"tool_input":'*${toShell(x)}*`),
  ]
  // Words are looked for from the tool's input on: its answer has to stand behind,
  // and the other names before, or it may be the input that says them.
  const body = '"tool_input":{'
  const names = [
    ...(event === 'PostToolUse' ? [[body, '"tool_response":']] : [[body]]),
    ...(tool.length === 0 ? [] : [['"tool_name":"', body]]),
    ...(mode.length === 0 ? [] : [['"permission_mode":"', body]]),
    ...(cwd.length === 0 ? [] : [['"cwd":"', body]]),
  ]
  const trusted = [
    `${place}/only-when.json`,
    `${place}/settings.json`,
    ...Object.keys(files),
  ]
  return [
    `# Written by the only-when mod from ${place}/only-when.json. Change that file, not this one.`,
    '# A function is read to its end before it is begun: a half-written gate takes nothing from the input.',
    '_ow_gate() {',
    '  # Not newer than the descriptions, the settings and the files of the hook, a gate is not to be trusted.',
    `  for _ow_f in ${trusted.map(pathOf).join(' ')}; do`,
    `    [ -e "$_ow_f" ] && [ ${pathOf(`${place}/${FOLDER}/${name}`)} -nt "$_ow_f" ] || return 0`,
    '  done',
    ...(file.some(path => path.includes('*'))
      ? [
          '  # Names are to be looked for, and this shell was told not to.',
          '  case $- in *f*) return 0;; esac',
        ]
      : []),
    '  # This shell does not say when it could not give the input back.',
    '  [ -z "${ZSH_VERSION-}" ] || return 0',
    `  ${isShort ? 'IFS= read -r _ow_i' : '_ow_i=$(cat)'}`,
    ...(isShort
      ? [
          '  # That is all of it. If there is more after all, the hook gets that, too.',
          `  while IFS= read -r _ow_r || [ -n "$_ow_r" ]; do _ow_i=$_ow_i'\n'$_ow_r; done`,
        ]
      : []),
    `  if [ \${#_ow_i} -le ${LONGEST} ]; then`,
    '    _ow_w=',
    ...[
      ...(words.length === 0
        ? []
        : [`case "$_ow_i" in ${words.join('|')}) _ow_w=1;; esac`]),
      // What is not known wakes the hook: an input in another form, or a subagent
      // without its type.
      ...names.map(isKnownBy),
      ...(agent.length === 0
        ? []
        : [
            `case "$_ow_i" in *'"agent_type":"'*'"tool_input":{'*) ;; *'"agent_id":'*) _ow_w=1;; esac`,
          ]),
      ...file.flatMap(looksFor),
      '[ -n "$_ow_w" ] || exit 0',
    ].map(line => `    ${line}`),
    '  fi',
    '  # The input is given back. Some shells need room on the disk for that and end without it: tried first, and if there is none the hook gets it here.',
    '  { :; } 2>/dev/null <<_OW_END || { _ow_run; exit; }',
    '$_ow_i',
    '_OW_END',
    '  exec <<_OW_END',
    '$_ow_i',
    '_OW_END',
    '}',
    `_ow_run() { printf '%s\\n' "$_ow_i" 2>/dev/null | /bin/sh -c ${quoted(run)}; }`,
    '_ow_gate',
    '',
  ].join('\n')
}
