import { Loadable, useLoad } from '@/components/useLoad'
import type { CronJob } from '@/lib/types'
import { rpc } from '@/state/client'
import { toast } from '@/state/store'

/** Scheduled agent runs (cron.manage). */
export function CronView() {
  const jobs = useLoad(() => rpc<{ jobs?: CronJob[]; warning?: string | null; gateway_running?: boolean }>('cron.manage', { action: 'list', include_disabled: true }))

  const act = async (action: 'pause' | 'resume' | 'remove', job: CronJob) => {
    if (action === 'remove' && !confirm(`Delete "${job.name ?? job.job_id}"?`)) {
      return
    }

    try {
      const r = await rpc<{ success?: boolean; error?: string }>('cron.manage', { action, name: job.job_id })

      if (r.success === false) {
        toast(r.error ?? `${action} failed`, 'error')
      }

      void jobs.reload()
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  const add = async (form: HTMLFormElement) => {
    const f = Object.fromEntries(new FormData(form)) as Record<string, string>

    try {
      const r = await rpc<{ success?: boolean; error?: string }>('cron.manage', {
        action: 'add',
        name: f.name || null,
        schedule: f.schedule,
        prompt: f.prompt,
        deliver: f.deliver || null,
        repeat: f.repeat || null
      })

      if (r.success === false) {
        toast(r.error ?? 'Could not add job', 'error')
      } else {
        form.reset()
      }

      void jobs.reload()
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  return (
    <div data-part="page" data-page="cron">
      <header>
        <h1>Scheduled</h1>
        <button onClick={() => void jobs.reload()}>Reload</button>
      </header>
      {jobs.data?.warning && <p data-part="warning">{jobs.data.warning}</p>}
      <Loadable error={jobs.error} loading={jobs.loading} />

      <table data-part="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Schedule</th>
            <th>Next run</th>
            <th>Last</th>
            <th>Deliver</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {jobs.data?.jobs?.map(j => {
            const paused = j.paused || j.enabled === false || j.state === 'paused'

            return (
              <tr data-paused={paused || undefined} key={j.job_id}>
                <td title={j.prompt_preview}>{j.name ?? j.job_id}</td>
                <td>{j.schedule}</td>
                <td>{j.next_run_at ? new Date(j.next_run_at).toLocaleString() : '—'}</td>
                <td>{j.last_status ?? '—'}</td>
                <td>{j.deliver ?? 'local'}</td>
                <td>
                  <button onClick={() => void act(paused ? 'resume' : 'pause', j)}>{paused ? 'Resume' : 'Pause'}</button>
                  <button onClick={() => void act('remove', j)}>Delete</button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <form
        aria-label="New scheduled job"
        data-part="form"
        onSubmit={e => {
          e.preventDefault()
          void add(e.currentTarget)
        }}
      >
        <h2>New job</h2>
        <input name="name" placeholder="Name (optional)" />
        <input name="schedule" placeholder='Schedule: "every 60m", "0 9 * * *", "2026-11-01T09:00"' required />
        <textarea name="prompt" placeholder="What should Hermes do?" required rows={3} />
        <input name="deliver" placeholder="Deliver to (e.g. telegram, local)" />
        <input name="repeat" placeholder="Repeat count (blank = forever)" />
        <button type="submit">Schedule</button>
      </form>
    </div>
  )
}
