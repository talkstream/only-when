// Behind its gate, does a hook do to the byte what it does alone, and sleep exactly when the mod says it is not needed?
// Random conditions, calls and states of the gate, in the real shells; then calls in a form no gate was written for.
// Everything lives in a throwaway folder; the settings folder of the test is `conf`.
//
//     node --import ./resolve.mjs shells.mjs [SEED] [ROUNDS]     # exit code 1 if anything differs
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { commandOf, gateOf, openGate } = await import('../hooks/gate.ts')
const { isNeeded } = await import('../hooks/decide.ts')
const { readRegistry } = await import('../hooks/registry.ts')

const start0 = Number(process.argv[2] ?? 11)
let seed = start0
const rnd = n => (seed = (seed * 48271) % 2147483647) % n
const pick = a => a[rnd(a.length)]
const WORDS = ['build', 'sh[!a-z]', 'make*test', '[Mm]ake', "it's", '$HOME', '`x`', 'a b', 'x;y', '"q"', '\\*', '(z)', '&&', 'ж', '#c', '~/x', '<in', '|', 'x[]a]', '{b}', 'back\\\\slash', '!no', 'a=b', 'yt-dlp', '\\[x', 'rm[!a-z]', 'x[!-a]', '[0-9]*k', 'ж*к', 'dry-run', 'a^b', 'x[a^]', '_OW_END']
const TEXTS = ['npm run build', 'sh -c x', 'shell', 'make -C /x test "a b"', 'axb', 'cmake', "it's", 'echo $HOME', '`x`', 'x;y', 'say "q"', '2*3', '(z)', 'a && b', 'жук', '#c', 'cat ~/x', 'sort <in', 'a | b', 'x]', 'xa', '{b}', 'back\\slash', '!no', 'a=b', 'yt-dlp u', '[x', 'ls\nsh y', 'tab\there', '', 'rmX', 'rmж', 'rm x', 'x-', '7 k', '--dry-run', 'a^b', 'x^', 'z'.repeat(9000), 'x\n_OW_END\ny', '$(id) ${x}']
const HOOKS = {
  silent: 'cat >/dev/null; echo ran >&2',
  braces: "cat >/dev/null; echo ran >&2; echo '{}'",
  denies: 'cat >/dev/null; echo ran >&2; exit 2',
  comment: 'cat >/dev/null; echo ran >&2; exit 1 # why not',
  case: 'i=$(cat); echo ran >&2; case "$i" in *toolu_*) printf %s "$i" | wc -c; exit 2;; *) echo EMPTY;; esac',
  echoes: 'echo ran >&2; cat',
  background: 'cat >/dev/null; echo ran >&2; (sleep 2 >/dev/null 2>&1 &); exit 2',
  heredoc: "cat >/dev/null; echo ran >&2; cat <<'X'\nit's\nX\n",
  execs: "exec sh -c 'echo ran >&2; cat; exit 3'",
  several: 'set -eu\necho ran >&2\ncat\nfalse',
  noend: 'cat >/dev/null; echo ran >&2; printf no-line-end',
}
const STATES = ['good', 'good', 'good', 'good', 'no gate', 'registry newer', 'same second', 'settings newer', 'script newer', 'script gone', 'registry gone', 'open', 'cut', 'disk full', 'disk full']

const SHELLS = ['/bin/sh', '/bin/dash', '/bin/bash'].filter(x => existsSync(x))
// A shell complains of a language the system does not have: only those that are there.
const known = new Set(['C', ...spawnSync('locale', ['-a'], { encoding: 'utf8' }).stdout.split('\n').map(x => x.replace(/utf-?8$/i, 'UTF-8'))])
const LANGUAGES = ['en_US.UTF-8', 'C', 'ru_RU.UTF-8', 'C.UTF-8'].filter(x => known.has(x))

const tmp = mkdtempSync(join(tmpdir(), 'only-when-shells-'))
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))
for (const d of ['/home/.f', '/work/.f', '/home/conf/only-when.d']) mkdirSync(tmp + d, { recursive: true })
for (const f of ['/home/.f/there.md', '/work/.f/rule one.md', '/work/.f/.dot.md']) writeFileSync(tmp + f, '')
const at = path => path.replace('~', tmp + '/home')
const place = '~/conf', registry = place + '/only-when.json', settings = place + '/settings.json', gate = at(place + '/only-when.d/own')
const own = tmp + '/home/own.sh', lib = "~/li'b x.py", sha = 'a'.repeat(64)

let n = 0, bad = 0
const seen = {}
for (let k = 0; k < Number(process.argv[3] ?? 100); k += 1) {
  const some = (all, p) => (rnd(p) ? [] : [pick(all)])
  const when = {
    input: Array.from({ length: 1 + rnd(3) }, () => pick(WORDS)), cwd: some(['wo*k', '/ot[!a-z]', "o'c", '/work[!a-z]'], 5), mode: some(['plan'], 6),
    agent: some(['sec:*', 'one'], 6), tool: some(['Bash', 'Edit', 'mcp__x__*', 'Task', 'B*'], 12), file: some(['{cwd}/.f/rule*.md', '~/.f/there.md', '~/.f/gone.md', '{cwd}/.f/no*.md', '{cwd}/.f/*.md', '~/.f/*.txt'], 6),
  }
  const event = pick(['PreToolUse', 'PostToolUse']), tool = pick(['Bash', 'Edit', 'Write', 'mcp__x__y', 'Monitor', 'Agent']), mode = pick(['default', 'plan']), agent = pick([undefined, 'sec:scan', 'one', 'other']), cwd = pick(['/work', '/other', "/o'c"])
  const input = { command: pick(TEXTS) + ' ' + pick(TEXTS), description: pick(TEXTS) }, answer = { stdout: pick(TEXTS) }
  const how = pick(Object.keys(HOOKS)), state = pick(STATES), run = HOOKS[how]
  const check = { name: 'own', event, run, when, files: { [own]: sha, [lib]: sha } }
  const { problem } = readRegistry(JSON.stringify({ checks: [check] }))
  if (problem) { console.log('REFUSED', problem); bad += 1; continue }
  const payload = JSON.stringify({ session_id: 's', transcript_path: '/t', cwd, permission_mode: mode, ...(agent ? { agent_type: agent } : {}), hook_event_name: event, tool_name: tool, tool_input: input, ...(event === 'PostToolUse' ? { tool_response: answer } : {}), tool_use_id: 'toolu_' + k })
  if (Math.abs(payload.length - 20000) < 600) continue
  const present = new Set(when.file.filter(f => ['{cwd}/.f/rule*.md', '~/.f/there.md', '{cwd}/.f/*.md'].includes(f)))
  const text = payload.length > 20000 ? payload : JSON.stringify(input) + (event === 'PostToolUse' ? '\n' + JSON.stringify(answer) : '')
  const ran = !['good', 'disk full'].includes(state) || isNeeded(check, { event, tool, text, cwd, mode, agent }, present)

  for (const f of [at(registry), at(settings), own, at(lib)]) { writeFileSync(f, 'x'); utimesSync(f, 1000, 1000) }
  const whole = gateOf(check, place, event === 'PreToolUse' && tool === 'Bash')
  writeFileSync(gate, state === 'open' ? openGate('x') : state === 'cut' ? whole.slice(0, 40 + rnd(whole.length - 60)) : whole)
  utimesSync(gate, 1500, 1500)
  if (state === 'no gate') rmSync(gate)
  if (state === 'registry newer') utimesSync(at(registry), 2000, 2000)
  if (state === 'settings newer') utimesSync(at(settings), 2000, 2000)
  if (state === 'same second') utimesSync(at(settings), 1500.4, 1500.4)
  if (state === 'script newer') utimesSync(at(lib), 2000, 2000)
  if (state === 'script gone') rmSync(at(lib))
  if (state === 'registry gone') rmSync(at(registry))

  // On a full disk no shell can write a file; the hook alone is asked under the same limit. zsh is not asked to let sleep at all.
  for (const sh of SHELLS) {
    const env = { HOME: tmp + '/home', PATH: '/usr/bin:/bin', LC_ALL: pick(LANGUAGES) }
    const full = state === 'disk full' && !['heredoc'].includes(how)
    const start = line => spawnSync(full ? '/bin/bash' : sh, full ? ['-c', `trap '' XFSZ; ulimit -f 0; exec "$0" -c "$1"`, sh, line] : ['-c', line], { input: payload + '\n', cwd: tmp + '/work', env, encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL' })
    const alone = start(run), got = start(commandOf(check, place)), did = got.stderr.includes('ran\n')
    const heard = got.stderr.replace(/^.*cannot create temp file for here document.*\n/m, '')
    const same = got.status === alone.status && got.stdout === alone.stdout && heard === alone.stderr
    // A cut gate is never written; if there is one, the shell refuses with code 2 or the hook runs with all of its input.
    const isRight = state === 'cut' ? got.status === 2 || (did && got.status === alone.status && got.stdout === alone.stdout) : ran ? same : got.status === 0 && got.stdout === '' && got.stderr === ''
    n += 1
    const key = `${state}: ${did ? 'ran' : 'slept'}`
    seen[key] = (seen[key] ?? 0) + 1
    if (!isRight) {
      bad += 1
      if (bad < 6) console.log('DIFF', sh, state, how, JSON.stringify({ ran, did, status: [alone.status, got.status], out: [alone.stdout.slice(0, 80), got.stdout.slice(0, 80)], err: got.stderr.slice(0, 200) }), JSON.stringify(when), '\n', payload.slice(0, 300))
    }
  }
}

// Claude Code writes a call as one object on one line today, a tool's answer behind its input. In another form the hook has to run: a gate that does not know what it reads lets nothing sleep.
// Two changes no gate can see, so live.py looks for them: letters written as codes (`\u00e9`), and a subagent's call that has lost both of its fields.
const before = { session_id: 's', cwd: '/w/site', permission_mode: 'plan', agent_id: 'a', agent_type: 'sec:scan', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'vercel --prod' } }
const after = { ...before, hook_event_name: 'PostToolUse', tool_response: { stdout: 'FATAL' } }
const without = (call, key) => JSON.stringify(Object.fromEntries(Object.entries(call).map(([k, v]) => [k === key ? 'x_' + key : k, v])))
const formsOf = (call, key) => ({ 'several lines': JSON.stringify(call, null, 2), 'a space after each colon': JSON.stringify(call).replaceAll('":', '": '), ['another name for ' + key]: without(call, key) })
const { tool_input, ...rest } = after
const CALLS = [
  ['input', { input: ['vercel'] }, formsOf(before, 'tool_input')], ['tool', { tool: ['Bash'] }, formsOf(before, 'tool_name')], ['cwd', { cwd: ['/site'] }, formsOf(before, 'cwd')],
  ['mode', { mode: ['plan'] }, formsOf(before, 'permission_mode')], ['agent', { agent: ['sec:*'] }, formsOf(before, 'agent_type')],
  // A condition that names a field, and a name that is said by the input alone.
  ['input', { input: ['"command":"vercel'] }, formsOf(before, 'tool_input')],
  ['tool', { tool: ['Bash'] }, { 'the name only in the input': without({ ...before, tool_input: { command: 'x', tool_name: 'Edit' } }, 'tool_name') }],
  ['agent', { agent: ['sec:*'] }, { 'the type only in the input': without({ ...before, tool_input: { command: 'x', agent_type: 'other' } }, 'agent_type') }],
  // A hook on Bash is started for a Monitor command, too.
  ['tool', { tool: ['Bash'] }, { 'the other name of the tool': JSON.stringify({ ...before, tool_name: 'Monitor' }) }],
  // Whatever comes, the hook gets it to the byte. (But for empty lines at the very end: `$(cat)` drops them, and to JSON they are nothing.)
  ['input', { input: ['vercel'] }, { 'a space first': ' ' + JSON.stringify(before), 'a return at the end': JSON.stringify(before) + '\r', 'a line behind it': JSON.stringify(before) + '\nmore', 'no object': '["vercel"]' }],
  ['answer', { input: ['FATAL'] }, { ...formsOf(after, 'tool_response'), 'the answer before the input': JSON.stringify({ ...rest, tool_input }) }],
]
for (const [kind, when, forms] of CALLS)
  for (const isShort of kind === 'answer' ? [false] : [true, false]) {
    for (const f of [at(registry), at(settings), own]) { writeFileSync(f, 'x'); utimesSync(f, 1000, 1000) }
    const check = { name: 'own', event: kind === 'answer' ? 'PostToolUse' : 'PreToolUse', run: 'cat; exit 2', when, files: { [own]: sha } }
    writeFileSync(gate, gateOf(check, place, isShort))
    utimesSync(gate, 1500, 1500)
    for (const [form, text] of Object.entries(forms))
      for (const sh of SHELLS) {
        const got = spawnSync(sh, ['-c', commandOf(check, place)], { input: text + '\n', cwd: tmp + '/work', env: { HOME: tmp + '/home', PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 8000 })
        n += 1
        if (got.status === 2 && got.stdout === text + '\n') continue
        bad += 1
        console.log('SLEPT', sh, kind, isShort ? 'read' : 'cat', form)
      }
  }
console.log(`compared ${n}, different ${bad}, seed ${start0}, ${SHELLS.join(' ')}`, seen)
process.exitCode = bad > 0 ? 1 : 0
