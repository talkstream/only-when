// The mod's own generator for the bench: [{check, place, isShort}] on stdin, [{command, gate}] on stdout.
import { readFileSync } from 'node:fs'

const { commandOf, gateOf } = await import('../hooks/gate.ts')
const { readRegistry } = await import('../hooks/registry.ts')

const rows = JSON.parse(readFileSync(0, 'utf8'))
const { problem } = readRegistry(JSON.stringify({ checks: rows.map(row => row.check) }))
if (problem) throw new Error(problem)
console.log(
  JSON.stringify(
    rows.map(({ check, place, isShort }) => ({
      command: commandOf(check, place),
      gate: gateOf(check, place, isShort),
    })),
  ),
)
