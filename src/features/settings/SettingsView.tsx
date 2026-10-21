import { useState } from 'react'

import { Loadable, useLoad } from '@/components/useLoad'
import { desktop } from '@/lib/desktop'
import { setConfig } from '@/state/actions'
import { boot, rest, rpc } from '@/state/client'
import { toast, useApp } from '@/state/store'

/** Backend status, connection, and the handful of global config.set keys. */
export function SettingsView() {
  const status = useLoad(() => rest<Record<string, unknown>>('/api/status'))
  const insights = useLoad(() => rpc<Record<string, unknown>>('insights.get', { days: 30 }))
  const conn = useApp(s => s.connection)
  const activeId = useApp(s => s.activeId)
  const [log, setLog] = useState('')

  const apply = async (key: string, value: string) => {
    const r = await setConfig(key, value)

    if (r) {
      toast(`${key} → ${value}`)
    }
  }

  return (
    <div data-part="page" data-page="settings">
      <header>
        <h1>Settings</h1>
      </header>

      <section aria-label="Agent">
        <h2>Agent defaults</h2>
        <p>
          <small>Applies to the profile. Model is chosen per chat from the chat header.</small>
        </p>
        <SettingRow hint="off | low | medium | high | xhigh" label="Reasoning effort" onApply={v => apply('reasoning', v)} />
        <SettingRow hint="true | false — skip approval prompts" label="YOLO mode" onApply={v => apply('yolo', v)} />
        <SettingRow hint="fast | normal | auto" label="Fast mode" onApply={v => apply('fast', v)} />
        <SettingRow hint="name or none" label="Personality" onApply={v => apply('personality', v)} />
        <SettingRow hint='text, or "clear"' label="Custom system prompt" onApply={v => apply('prompt', v)} />
        <div data-part="setting">
          <span>Working directory</span>
          <button
            onClick={async () => {
              const dir = await desktop.pickDirectory()

              if (dir) {
                await setConfig('cwd', dir, activeId)
                toast(`cwd → ${dir}`)
              }
            }}
          >
            Choose folder…
          </button>
        </div>
      </section>

      <section aria-label="Usage">
        <h2>Last 30 days</h2>
        <Loadable error={insights.error} loading={insights.loading} />
        {insights.data && <pre>{JSON.stringify(insights.data, null, 2)}</pre>}
      </section>

      <section aria-label="Backend">
        <h2>Backend</h2>
        <dl>
          <dt>Mode</dt>
          <dd>{conn?.mode}</dd>
          <dt>URL</dt>
          <dd>{conn?.baseUrl}</dd>
        </dl>
        <Loadable error={status.error} loading={status.loading} />
        {status.data && (
          <details>
            <summary>
              Hermes {String(status.data.version)} · gateway {String(status.data.gateway_state ?? '')}
            </summary>
            <pre>{JSON.stringify(status.data, null, 2)}</pre>
          </details>
        )}
        <button onClick={() => void boot(true)}>Restart backend</button>
        <button onClick={async () => setLog(await desktop.backendLog())}>Show backend log</button>
        {log && <pre data-part="log">{log}</pre>}
      </section>
    </div>
  )
}

function SettingRow({ hint, label, onApply }: { hint: string; label: string; onApply(v: string): void }) {
  const [v, setV] = useState('')

  return (
    <form
      data-part="setting"
      onSubmit={e => {
        e.preventDefault()

        if (v.trim()) {
          onApply(v.trim())
        }
      }}
    >
      <label>
        <span>{label}</span>
        <input onChange={e => setV(e.target.value)} placeholder={hint} value={v} />
      </label>
      <button type="submit">Apply</button>
    </form>
  )
}
