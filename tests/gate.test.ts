import { describe, expect, test } from 'claude-code/testing'

import type { When } from '../hooks/decide'
import { commandOf, gateOf, openGate } from '../hooks/gate'

const gate = (when: When, files?: Record<string, string>, isShort = true) =>
  gateOf(
    {
      name: 'guard',
      event: 'PreToolUse',
      run: 'guard.sh',
      when,
      ...(files ? { files } : {}),
    },
    '~/.claude',
    isShort,
  )
const lineWith = (text: string | undefined, part: string) =>
  text
    ?.split('\n')
    .find(line => line.includes(part))
    ?.trim()

describe('gate', () => {
  test('without its gate the command is the hook as it was', () => {
    expect(
      commandOf({ name: 'guard', run: 'bash guard.sh' }, '~/.claude'),
    ).toBe(
      `[ -r "$HOME"'/.claude/only-when.d/guard' ] && . "$HOME"'/.claude/only-when.d/guard'; bash guard.sh`,
    )
    expect(commandOf({ name: 'guard', run: 'x' }, "/it's")).toBe(
      `[ -r '/it'\\''s/only-when.d/guard' ] && . '/it'\\''s/only-when.d/guard'; x`,
    )
  })

  test('it asks whether it is newer than the registry, the settings and the files of the hook, before it reads anything', () => {
    expect(gate({ input: ['x'] }, { '~/guard.sh': '', "/li'b.py": '' }))
      .toContain(`
  for _ow_f in "$HOME"'/.claude/only-when.json' "$HOME"'/.claude/settings.json' "$HOME"'/guard.sh' '/li'\\''b.py'; do
    [ -e "$_ow_f" ] && [ "$HOME"'/.claude/only-when.d/guard' -nt "$_ow_f" ] || return 0
  done
  # This shell does not say when it could not give the input back.
  [ -z "\${ZSH_VERSION-}" ] || return 0
  IFS= read -r _ow_i
  # That is all of it. If there is more after all, the hook gets that, too.
  while IFS= read -r _ow_r || [ -n "$_ow_r" ]; do _ow_i=$_ow_i'
'$_ow_r; done
`)
  })

  test('it ends the shell or gives the input back, and starts the hook itself only when there is no room for that', () => {
    expect(gate({ input: ['x'] })).toEndWith(`    [ -n "$_ow_w" ] || exit 0
  fi
  # The input is given back. Some shells need room on the disk for that and end without it: tried first, and if there is none the hook gets it here.
  { :; } 2>/dev/null <<_OW_END || { _ow_run; exit; }
$_ow_i
_OW_END
  exec <<_OW_END
$_ow_i
_OW_END
}
_ow_run() { printf '%s\\n' "$_ow_i" 2>/dev/null | /bin/sh -c 'guard.sh'; }
_ow_gate
`)
  })

  test('each kind is looked for where the input names it', () => {
    expect(
      lineWith(
        gate({
          input: ['rm[!0-1]', 'a b'],
          tool: ['mcp__x__*', 'Edit'],
          agent: ['sec:*'],
          cwd: ['/site'],
        }),
        '/site',
      ),
    ).toBe(
      `case "$_ow_i" in *'"tool_name":"mcp__x__'*|*'"tool_name":"Edit"'*|*'"agent_type":"sec:'*|*'"cwd":"'*/site*|*'"tool_input":'*rm[!01]*|*'"tool_input":'*a\\ b*) _ow_w=1;; esac`,
    )
    expect(gate({ tool: ['Bash'] }), 'and its second name').toContain(
      `case "$_ow_i" in *'"tool_name":"Bash"'*|*'"tool_name":"Monitor"'*) _ow_w=1;; esac`,
    )
    // An input in a form it was not written for wakes the hook.
    const after = { name: 'guard', event: 'PostToolUse', run: 'guard.sh' }
    expect(
      gateOf({ ...after, when: { input: ['x'] } }, '~/.claude', false),
      'what the tool answered stands behind its input',
    ).toContain(
      `    case "$_ow_i" in '{"'*'"tool_input":{'*'"tool_response":'*'}') ;; *) _ow_w=1;; esac\n`,
    )
    const known = (name: string): string =>
      `    case "$_ow_i" in '{"'*'${name}'*'}') ;; *) _ow_w=1;; esac\n`
    const cases: [When, string[]][] = [
      [{ input: ['x'] }, ['"tool_input":{']],
      [{ file: ['~/flag'] }, ['"tool_input":{']],
      [
        { tool: ['Edit'] },
        ['"tool_input":{', `"tool_name":"'*'"tool_input":{`],
      ],
      [
        { mode: ['plan'] },
        ['"tool_input":{', `"permission_mode":"'*'"tool_input":{`],
      ],
      [{ cwd: ['/site'] }, ['"tool_input":{', `"cwd":"'*'"tool_input":{`]],
    ]
    for (const [when, names] of cases)
      expect(gate(when)).toContain(names.map(known).join(''))
    expect(gate({ agent: ['x'] }), 'a subagent without its type').toContain(
      `    case "$_ow_i" in *'"agent_type":"'*'"tool_input":{'*) ;; *'"agent_id":'*) _ow_w=1;; esac\n`,
    )
  })

  test('a file is looked for, and a folder that cannot be listed may hold it', () => {
    const text = gate({ file: ['{cwd}/.x/rule*.md', '~/flag', '/a*'] })
    const lines = [
      `for _ow_f in './.x/rule'*'.md'; do [ -e "$_ow_f" ] && _ow_w=1; done`,
      `[ ! -e './.x' ] || [ -r './.x' ] || _ow_w=1`,
      `for _ow_f in "$HOME"'/flag'; do [ -e "$_ow_f" ] && _ow_w=1; done`,
      `[ ! -e '/' ] || [ -r '/' ] || _ow_w=1`,
    ]
    for (const line of lines) expect(text).toContain(line)
  })

  test('an input that can be long is not read a byte at a time', () => {
    expect(gate({ input: ['x'] }, undefined, false)).toContain(
      '\n  _ow_i=$(cat)\n',
    )
  })

  test('no condition, no gate; and an open one says why', () => {
    for (const when of [{}, { input: [] }]) expect(gate(when)).toBeUndefined()
    expect(openGate('two\nlines')).toBe(
      '# Every call reaches the hook: two lines.\nreturn 0\n',
    )
  })
})
