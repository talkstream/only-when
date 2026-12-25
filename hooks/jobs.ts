// Something to do on a schedule, by one open session for all of them: whichever
// marks the job first runs it, so nothing is lost when a session closes.
import type { EngineInterface } from 'claude-code'
import type { Job } from './registry'
import { change } from './shared'
import { placeOf, realOf, registryOf } from './world'

const KEY = 'jobs'
const UNIT = { s: 1000, m: 60_000, h: 3_600_000 } as const
/** How often a session looks whether something is due. */
export const LOOK_MS = 30_000
/** The longest a job may take: the engine ends a process after that. */
const LONGEST_MS = 600_000

/**
 * Of one job: when it was last begun and, once it ended, its exit code and its
 * words: what it printed, or what it complained of when it failed.
 */
export type JobState = {
  startedAt: number
  endedAt?: number
  exitCode?: number
  words?: string
}
export type JobStates = Readonly<Record<string, JobState>>

/**
 * `10m` in milliseconds; undefined for anything that is no number with s, m or h,
 * or is shorter than a look.
 */
export const periodOf = (every: string): number | undefined => {
  const found = /^(\d+)(s|m|h)$/.exec(every)
  const ms = found ? Number(found[1]) * UNIT[found[2] as keyof typeof UNIT] : 0
  return ms >= LOOK_MS ? ms : undefined
}

export const dueOf = (
  jobs: readonly Job[],
  states: JobStates,
  now: number,
): Job[] =>
  jobs.filter(job => {
    const period = periodOf(job.every)
    if (period === undefined) return false
    const state = states[job.name]
    // A start in the future is a clock that was set back.
    if (!state || state.startedAt > now) return true
    // One that still runs is left alone. One whose session closed never says that
    // it ended: it is taken over once it must have.
    if (state.endedAt === undefined && now - state.startedAt < LONGEST_MS)
      return false
    return now - state.startedAt >= period
  })

/**
 * Runs a job, in the settings folder whichever session it is: a project does not
 * get to say what a job finds beside it. Its words reach the person once, in the
 * session that ran it, and again only when they are others than last time.
 */
async function runOne(
  $: EngineInterface,
  job: Job,
  startedAt: number,
  before: string | undefined,
): Promise<void> {
  const cwd = await realOf($, (await placeOf($)) ?? '/')
  const { exitCode, said } = await $.process
    .run(['/bin/sh', '-c', job.run], { cwd, timeoutMs: LONGEST_MS })
    .then(
      ({ exitCode: code, stdout, stderr }) => ({
        exitCode: code,
        said: code === 0 ? stdout : `failed (${code}) ${stderr}`,
      }),
      (error: unknown) => ({
        exitCode: undefined,
        said: `failed: ${error instanceof Error ? error.message : 'it could not be run'}`,
      }),
    )
  const words = said.trim().slice(0, 200)
  if (words !== '' && words !== before) $.ui.toast(`${job.name}: ${words}`)
  const state: JobState = {
    startedAt,
    endedAt: await $.clock.now(),
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(words === '' ? {} : { words }),
  }
  await change<JobStates>($, KEY, (held = {}) => ({
    ...held,
    [job.name]: state,
  }))
}

/**
 * One look: takes what is due, marks it as begun before it runs, so that no other
 * session runs it too.
 */
export async function runDue($: EngineInterface): Promise<void> {
  const jobs = (await registryOf($))?.jobs ?? []
  if (jobs.length === 0) return
  const now = await $.clock.now()
  let due: { job: Job; before: string | undefined }[] = []
  const isMine = await change<JobStates>($, KEY, (held = {}) => {
    due = dueOf(jobs, held, now).map(job => ({
      job,
      before: held[job.name]?.words,
    }))
    if (due.length === 0) return undefined
    return {
      ...held,
      ...Object.fromEntries(
        due.map(({ job, before }) => [
          job.name,
          {
            startedAt: now,
            ...(before === undefined ? {} : { words: before }),
          },
        ]),
      ),
    }
  })
  if (isMine)
    await Promise.all(due.map(({ job, before }) => runOne($, job, now, before)))
}

export async function jobStatesOf($: EngineInterface): Promise<JobStates> {
  return ((await $.store.get(KEY).catch(() => undefined)) ?? {}) as JobStates
}
