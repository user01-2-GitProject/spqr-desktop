import { useState } from 'react'

import { Loadable, useLoad } from '@/components/useLoad'
import type { McpServer, Toolset } from '@/lib/types'
import { rpc } from '@/state/client'
import { toast } from '@/state/store'

/** Toolset toggles (profile-wide) and MCP server management. */
export function ToolsView() {
  const toolsets = useLoad(() => rpc<{ toolsets: Toolset[] }>('toolsets.list'))
  const mcp = useLoad(() => rpc<{ servers: McpServer[] }>('mcp.servers.list'))
  const [testResult, setTestResult] = useState<Record<string, string>>({})

  const toggle = async (t: Toolset) => {
    try {
      const r = await rpc<{ missing_servers?: string[]; unknown?: string[] }>('tools.configure', { action: t.enabled ? 'disable' : 'enable', names: [t.name] })

      if (r.unknown?.length) {
        toast(`Unknown: ${r.unknown.join(', ')}`, 'warn')
      }

      void toolsets.reload()
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  const test = async (name: string) => {
    setTestResult(r => ({ ...r, [name]: 'testing…' }))

    try {
      const r = await rpc<{ ok: boolean; tools?: unknown[]; error?: string | null; oauth_needed?: boolean }>('mcp.servers.test', { name }, 60_000)
      setTestResult(x => ({ ...x, [name]: r.ok ? `ok · ${r.tools?.length ?? 0} tools` : r.oauth_needed ? 'needs OAuth' : `failed: ${r.error}` }))
    } catch (e) {
      setTestResult(x => ({ ...x, [name]: String(e) }))
    }
  }

  const remove = async (name: string) => {
    if (!confirm(`Remove MCP server "${name}"?`)) {
      return
    }

    try {
      await rpc('mcp.servers.remove', { name })
      void mcp.reload()
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  const add = async (form: HTMLFormElement) => {
    const f = new FormData(form)
    const name = String(f.get('name') || '').trim()
    const target = String(f.get('target') || '').trim()

    if (!name || !target) {
      return
    }

    const config = /^https?:/i.test(target)
      ? { url: target }
      : { command: target.split(/\s+/)[0], args: target.split(/\s+/).slice(1) }

    try {
      await rpc('mcp.servers.add', { name, config, bearer_token: String(f.get('token') || '') || null }, 60_000)
      form.reset()
      void mcp.reload()
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  return (
    <div data-part="page" data-page="tools">
      <header>
        <h1>Tools & MCP</h1>
      </header>

      <section aria-label="Toolsets">
        <h2>Toolsets</h2>
        <Loadable error={toolsets.error} loading={toolsets.loading} />
        <ul data-part="list">
          {toolsets.data?.toolsets.map(t => (
            <li data-enabled={t.enabled || undefined} key={t.name}>
              <label>
                <input checked={t.enabled} onChange={() => void toggle(t)} type="checkbox" />
                <strong>{t.name}</strong> <small>{t.tool_count ?? 0} tools</small>
              </label>
              {t.description && <p>{t.description}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="MCP servers">
        <h2>MCP servers</h2>
        <Loadable error={mcp.error} loading={mcp.loading} />
        <ul data-part="list">
          {mcp.data?.servers.map(s => (
            <li data-enabled={s.enabled || undefined} key={s.name}>
              <strong>{s.name}</strong> <small>{s.transport}</small> <code>{s.url ?? s.command}</code>
              <button onClick={() => void test(s.name)}>Test</button>
              <button onClick={() => void remove(s.name)}>Remove</button>
              {testResult[s.name] && <small data-part="test-result">{testResult[s.name]}</small>}
            </li>
          ))}
        </ul>
        <form
          aria-label="Add MCP server"
          onSubmit={e => {
            e.preventDefault()
            void add(e.currentTarget)
          }}
        >
          <input name="name" placeholder="name" required />
          <input name="target" placeholder="https://… or command args" required />
          <input autoComplete="off" name="token" placeholder="bearer token (optional)" type="password" />
          <button type="submit">Add</button>
        </form>
      </section>
    </div>
  )
}
